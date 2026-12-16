# 05 · API y base Cloudflare D1

El **Resumen del mes** lee un solo archivo estático (`web/data/ultimo.json`). El **Histórico** y la
**Consulta** necesitan series de cualquier ciudad y rubro, y bajar archivos enteros por ciudad era
lento en redes lentas o con filtro. Por eso las series se sirven desde una base de datos.

```mermaid
flowchart LR
    G[gold · DuckDB] -->|uv run ipc d1| D[(Cloudflare D1<br/>tabla serie)]
    D --> A[functions/api/series.js<br/>Pages Functions]
    A -->|caché del borde| N[navegador]
    S[web/data/series/*/*.json] -.respaldo.-> N
```

## La base

Una fila por serie (ciudad × nivel de ingreso × rubro) con toda la historia en un arreglo JSON
alineado con `meta.fechas` ([src/ipc/d1.py](../src/ipc/d1.py)):

| tabla | columnas |
|---|---|
| `serie` | `ciudad`, `codigo`, `ingreso`, `valores` (clave primaria: las tres primeras) |
| `info` | `clave`, `valor` (`ultimo`, `fechas`) |

Son ~22 mil filas y ~19 MB. Guardar un mes por fila serían ~2 millones de filas, y el plan
gratuito de D1 solo permite escribir 100 mil filas al día. La carga es un *upsert* que solo
reescribe las series que cambiaron.

**Plan gratuito de D1**: 500 MB por base (5 GB por cuenta), 5 millones de filas leídas y 100 mil
escritas al día. El tablero lee de 5 a 60 filas por consulta y la caché del borde absorbe las
repetidas; un mes nuevo escribe ~22 mil filas.

## La API

`GET /api/series?ciudades=nacional,cali&rubros=07000000,07100000&v=2026-11`

```json
{"ultimo": "2026-11", "datos": {"cali": {"Pobres": {"07000000": [100.0, 100.4, ...]}}}}
```

- Hasta 30 ciudades (slugs de `meta.json`) y 40 rubros (códigos de 8 dígitos); otra cosa → 400.
- Consulta con parámetros enlazados (sin SQL armado con texto del usuario).
- Respuestas en la caché del borde de Cloudflare por una hora. El tablero agrega `v=<último mes>`,
  así que un mes nuevo nunca recibe una respuesta vieja.

## En el navegador

[web/app.js](../web/app.js) guarda en memoria cada serie ya bajada (ciudad, rubro), así que cambiar
de nivel de ingreso o de medida no hace otra petición. Si la API falla, usa los JSON estáticos por
partes (`web/data/series/<ciudad>/<parte>.json`); por eso el tablero también funciona con un
servidor local sin API.

## Comandos

```bash
npx wrangler login                     # una vez por equipo (abre el navegador)
uv run ipc d1                          # genera capas/gold/d1.sql y lo ejecuta en D1
uv run ipc d1 --solo-archivo           # solo genera el SQL
npx wrangler d1 execute ipc-colombia --local --file=capas/gold/d1.sql   # D1 local
npx wrangler pages dev                 # tablero + API en http://localhost:8788
```

La base se creó una sola vez con `npx wrangler d1 create ipc-colombia`; su id está en
[wrangler.toml](../wrangler.toml) (no es un secreto: solo funciona con las credenciales de la cuenta).
