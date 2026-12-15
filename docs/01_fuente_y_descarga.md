# 01 · Fuente y descarga automática

## La fuente

<https://appindices.dane.gov.co/> es la consulta dinámica del IPC base 2018 del DANE. Es un
**reporte de Power BI incrustado** ("embed for customers"): no tiene API documentada ni archivos
descargables, solo un botón para exportar lo que se ve en pantalla (con límites de filas, ver
[02](02_actualizar_a_mano.md)).

## Cómo la consulta el script

El navegador, para dibujar el reporte, hace tres llamadas que se pueden repetir desde Python
([src/ipc/descarga.py](../src/ipc/descarga.py)):

1. `GET https://appindices.dane.gov.co/getembedinfo` → un *embed token* público (vence en ~1 hora)
   y la URL del reporte, que trae el clúster de Power BI y el id del reporte.
2. `GET {cluster}/explore/reports/{id}/modelsAndExploration` → el id del modelo de datos.
3. `POST {cluster}/explore/querydata` → una **consulta semántica**: qué columnas del modelo, qué
   filtros. Es lo mismo que pide cada visual del reporte.

Las columnas que se piden son las mismas que salen en el xlsx exportado:

| Columna del xlsx | Tabla.columna del modelo |
|---|---|
| Año / Mes | `VW_DIM_TIEMPO.TIE_ANO` / `TIE_MES` |
| Nivel de ingresos | `VW_DIM_IPC_CONCEPTO.CPT_NOMBRE` |
| Cobertura Geografica | `VWDIM_IPC_CIUDAD.MUN_NOM` |
| Nivel de canasta | `VWDIM_IPC_CANASTA.CIP_TITULO_NIVEL` |
| División / Grupo / Clase / Subclase | `VWDIM_IPC_CANASTA.CIP_N15..N18_NOMBRE_v3` |
| Número Índice | `VWIPC_PAIS_CIUDAD.NUMERO_INDICE` |

La respuesta llega en el formato comprimido **DSR** de Power BI (cada fila trae solo lo que cambia
frente a la anterior, y los textos como índices a un diccionario); `decodificar_dsr` la convierte
en filas normales. Un mes completo son ~22.000 registros y tarda unos 5 segundos.

## Datos restringidos

El modelo marca cada dato con `Restriccion_Anonimizacion` = `Visible` o `Restringido`. El DANE
restringe, por ejemplo, los rubros y niveles de ingreso de las 10 ciudades pequeñas (solo difunde
su índice total). **El script solo pide datos `Visible`**, igual que el reporte: descarga
exactamente lo que cualquier persona ve y exporta desde la página.

## Validación contra la exportación manual

Para oct-2026, la descarga y el xlsx exportado a mano dan los mismos 22.025 registros, con
diferencia 0,00 en todos los índices y los mismos nombres de rubros. Las pruebas
`tests/test_gold.py` verifican además las cifras publicadas por el DANE (inflación anual 6,30 %,
Pobres 6,34 %, Ingresos altos 6,20 %, etc.).

## Automatización

[.github/workflows/actualizar.yml](../.github/workflows/actualizar.yml) corre `uv run ipc descargar`
todos los días del 5 al 15 de cada mes (el DANE publica hacia el día 5-8). Si hay un mes nuevo:
valida, corre las pruebas, hace commit de `capas/silver` y `web/data` y Cloudflare Pages vuelve a
publicar el tablero. Si no hay mes nuevo, no hace nada. Si falla, abre un *issue* en GitHub (llega
por correo) y queda el [plan B](02_actualizar_a_mano.md).

También se puede correr a mano desde la pestaña **Actions** → *Actualizar IPC* → **Run workflow**.

## Si deja de funcionar

El servicio no es una API pública documentada: el DANE o Microsoft pueden cambiarlo sin aviso.
Síntomas y qué revisar:

- `getembedinfo -> HTTP 4xx/5xx`: cambió la página; abrir appindices con DevTools → Network.
- `Respuesta inesperada de Power BI`: cambió el modelo (nombres de tablas o columnas); revisar
  con `POST {cluster}/explore/conceptualschema` (body `{"modelIds": [id]}`).
- Mientras tanto: [plan B](02_actualizar_a_mano.md).
