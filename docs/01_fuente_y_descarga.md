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

## Histórico completo

`uv run ipc descargar` solo suma meses nuevos de las series que ya existen. Para traer un rango
completo con todas las series visibles se usa `uv run ipc rellenar --desde 2019-01` (95 meses en
~8 minutos). Así se completó el 2026-12-15 el cruce ciudad × nivel de ingreso de las 13 ciudades
principales, que las exportaciones manuales del histórico no traían: silver pasó de ~600 mil a
~2,1 millones de registros.

Dato curioso que aparece al hacerlo: en abril de 2020 el índice de *Suministro de agua* y
*Alcantarillado* cae casi a cero para algunos niveles de ingreso en varias ciudades (los servicios
fueron gratuitos para los estratos bajos durante la pandemia). Es un dato real del DANE.

## Validación contra la exportación manual

Para oct-2026, la descarga y el xlsx exportado a mano dan los mismos 22.025 registros, con
diferencia 0,00 en todos los índices y los mismos nombres de rubros. Las pruebas
`tests/test_gold.py` verifican además las cifras publicadas por el DANE (inflación anual 6,30 %,
Pobres 6,34 %, Ingresos altos 6,20 %, etc.).

## Automatización

appindices **no acepta conexiones desde los servidores de GitHub Actions** (el intento se queda
esperando hasta el *timeout*; probado el 2026-12-15), así que la descarga corre en un Mac en
Colombia con una tarea de launchd:

- [scripts/actualizar_local.sh](../scripts/actualizar_local.sh): `git pull`, `uv run ipc descargar`
  y, si hay mes nuevo, pruebas + commit de `capas/silver` y `web/data` + push. Cloudflare Pages
  publica con el push. Si falla, muestra una notificación de macOS.
- [scripts/instalar_tarea_mac.sh](../scripts/instalar_tarea_mac.sh): instala la tarea para las
  10:00 a.m. de los días 5 a 15 de cada mes (el DANE publica hacia el día 5-8). Si el Mac está
  dormido a esa hora, corre al despertar. La tarea trabaja sobre su propio clon en
  `~/.local/share/ipc-colombia`, porque macOS no deja que las tareas de fondo lean `~/Documents`;
  así tampoco toca la copia de trabajo. Si cambias los scripts, vuelve a correr el instalador.

```bash
scripts/instalar_tarea_mac.sh                                   # una sola vez
launchctl kickstart gui/$(id -u)/co.andreshoyos.ipc-actualizar   # correrla ya
tail ~/Library/Logs/ipc-colombia/actualizar.log                 # ver qué hizo
```

Si no hay mes nuevo, no hace nada. GitHub Actions solo corre las pruebas en cada push.

## Si deja de funcionar

El servicio no es una API pública documentada: el DANE o Microsoft pueden cambiarlo sin aviso.
Síntomas y qué revisar:

- `getembedinfo -> HTTP 4xx/5xx`: cambió la página; abrir appindices con DevTools → Network.
- `Respuesta inesperada de Power BI`: cambió el modelo (nombres de tablas o columnas); revisar
  con `POST {cluster}/explore/conceptualschema` (body `{"modelIds": [id]}`).
- Mientras tanto: [plan B](02_actualizar_a_mano.md).
