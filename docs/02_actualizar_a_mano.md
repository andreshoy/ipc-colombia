# 02 · Plan B: actualizar a mano con el xlsx de appindices

Normalmente no hace falta: la tarea programada descarga el mes nuevo sola (ver
[01 · Fuente y descarga automática](01_fuente_y_descarga.md)). Esta guía es para cuando falle
(el DANE cambia el reporte, Power BI cambia su API) o para rehacer el histórico desde cero.

En resumen, el plan B mensual es:

```bash
# 1. Exportar el mes desde appindices (ver "Actualización mensual" abajo) a data/mensual/
# 2. Sumarlo al histórico, regenerar gold y los datos del tablero
uv run ipc agregar data/mensual/ipc_2026_12.xlsx
# 3. Revisar en local y publicar
python3 -m http.server 8000 --directory web
git add capas/silver web/data && git commit -m "Datos: IPC 2026-12 (exportación manual)" && git push
```

Guía oficial del DANE: <https://appindices.dane.gov.co/resources/pdf/guia_de_usuario.pdf>

## Qué datos bajamos y por qué

El DANE difunde oficialmente dos "dominios" (ver [04 · Metodología](04_metodologia_ponderadores.md)):

| Dominio oficial | Desagregación | Exportación |
|---|---|---|
| **Geográfico** | Nacional + ciudades × todos los niveles de canasta, para el Total de ingresos | **A · Ciudades** |
| **Nivel de ingreso** | Solo nacional × todos los niveles de canasta × Pobres, Vulnerables, Clase media, Altos | **B · Ingresos** |

Ciudad × nivel de ingreso **no** es un dominio oficial (la metodología lo descarta por tamaño de
muestra), así que no lo descargamos para el histórico. (La descarga automática sí lo trae para las 13
ciudades principales y el tablero lo muestra como "dato de consulta".)

¿Por qué los índices de subclase por ingreso? Si se usan los índices de subclase del Total con
los pesos de cada nivel de ingreso, la brecha sale mal (oct-2026: Pobres–Altos 0,11 pp en vez de
0,18 pp). Además, con las subclases por ingreso se puede explicar qué rubros abren o cierran la
brecha.

Siempre se exporta **solo `Número Índice`** y **todos los niveles de canasta** (Total, División,
Grupo, Clase, Subclase). Las variaciones se calculan del índice y las contribuciones con los
ponderadores.

## Histórico 2019 → 2026 (una sola vez, 10 archivos)

### A · Ciudades: 1 archivo por año (8 archivos)

| Filtro | Selección |
|---|---|
| Año | **Un año** (2019, 2020, … 2026) |
| Mes | Seleccionar todo |
| Cobertura geográfica | Todas |
| Ciudad | Todas |
| Nivel de ingresos | **Total Nivel de Ingresos** |
| Nivel de canasta | Total, División, Grupo, Clase, Subclase |
| División / Grupo / Clase / Subclase | Todas |
| Valor a graficar | Solo **Número Índice** (desmarca "Seleccionar todo") |

~94.000 filas por archivo (327 rubros × 24 geografías × 12 meses). Nombre:
`ipc_ciudades_2019.xlsx` … `ipc_ciudades_2026.xlsx`.

### B · Ingresos nacional: 2 archivos de 4 años

| Filtro | Selección |
|---|---|
| Año | **2019, 2020, 2021, 2022** (segundo archivo: 2023–2026) |
| Mes | Seleccionar todo |
| Cobertura geográfica | **Total Nacional** |
| Nivel de ingresos | Pobres, Vulnerables, Clase Media, Ingresos Altos |
| Nivel de canasta | Total, División, Grupo, Clase, Subclase |
| División / Grupo / Clase / Subclase | Todas |
| Valor a graficar | Solo **Número Índice** |

~63.000 filas por archivo (327 rubros × 4 ingresos × 48 meses). Nombre:
`ipc_ingresos_2019_2022.xlsx` y `ipc_ingresos_2023_2026.xlsx`.

### Sobre 2018
La base es **diciembre de 2018 = 100** para todas las series, así que el histórico consolidado
arranca con dic-2018 = 100 (lo genera el proceso) y datos reales desde enero de 2019. Si el filtro
de Año ofrece 2018, exporta también ese año con los dos esquemas y lo revisamos.

## Actualización mensual (1 archivo)

| Filtro | Selección |
|---|---|
| Año / Mes | El mes nuevo (p. ej. 2026 / Oct) |
| Cobertura geográfica / Ciudad | Todas |
| Nivel de ingresos | Seleccionar todo |
| Nivel de canasta | Todos |
| División / Grupo / Clase / Subclase | Todas |
| Valor a graficar | Solo **Número Índice** |

~39.000 filas. Nombre: `ipc_2026_10.xlsx`. Trae de más la combinación ciudad × ingreso; el
proceso la marca como "no oficial" y conserva los dos dominios oficiales.

## Cómo exportar

Sobre la tabla de resultados: menú **⋯** (arriba a la derecha) → **Exportar datos** → **.xlsx**.

**Verifica cada archivo** abriéndolo en Excel. Las primeras filas deben decir:
- ✅ `Medida es Número Índice` en "Filtros aplicados".
- ❌ No debe aparecer `Exported data limited to 150000 rows` (o `exceeded the allowed volume`).

El lector [src/ipc/lector.py](../src/ipc/lector.py) rechaza los archivos truncados.

## Formato del archivo (referencia)

Power BI exporta en dos formatos y el lector entiende ambos:

| Formato | Cómo se ve | Límite |
|---|---|---|
| Largo (una fila por medida) | notas arriba; columnas `Medida` y `Medida_Dinamica` | 150.000 filas |
| Ancho (una columna por medida) | dos filas de encabezado; notas al final | ~9.400 filas |

- Dimensiones: Año, Mes, Nivel de ingresos, Nivel de canasta, División, Grupo, Clase, Subclase
  (como `01110100 - Arroz`), Cobertura Geografica.
- Números como texto con coma decimal (`155,06`). Hay celdas vacías: 10 ciudades y "Otras áreas
  urbanas" no tienen subclases publicadas, pero igual ocupan filas.
- 24 geografías: Nacional, 22 ciudades y Otras áreas urbanas (San Andrés y Quibdó van dentro de
  esta última).

## Dónde guardar los archivos

Los xlsx van en tu computador y **no se suben a GitHub** (`data/` está en `.gitignore`: el
repositorio no redistribuye los archivos crudos del DANE):

| Carpeta | Para qué | Comando |
|---|---|---|
| `data/historico/` | Carga inicial por tramos | `uv run ipc reconstruir` (lee historico + mensual) |
| `data/mensual/` | Un archivo por mes nuevo | `uv run ipc agregar data/mensual/ipc_AAAA_MM.xlsx` |
| `data/referencia/` | Opcional: `anex-IPC-Indices-*.xlsx` del DANE | Activa el chequeo "Total nacional = anexo DANE" |

## Ponderadores (archivos de referencia)

En [referencia/](../referencia/) están los ponderadores oficiales del IPC base 2018 con los
códigos de la jerarquía:

- `ponderadores_subclase.csv`: 188 subclases × Pobres, Vulnerables, Clase Media, Altos, Total
- `ponderadores_division.csv`: 12 divisiones
- `ponderadores_ciudad.csv`: peso de 23 ciudades en el total nacional

Se versionan en el repositorio y los lee `src/ipc/gold.py`.

## Cómo se consolida

1. **Bronze**: cada archivo tal cual, con el nombre del archivo y la fecha de carga
   ([src/ipc/pipeline.py](../src/ipc/pipeline.py)).
2. **Silver** (`capas/silver/ipc_indices.parquet`): unión de todos los archivos con clave
   (fecha, nivel de ingreso, ciudad, nivel de canasta, código). Si una clave llega dos veces, gana
   el archivo cargado más reciente. Se agrega dic-2018 = 100 y se marca el dominio (oficial
   geográfico, oficial ingresos o consulta).
3. **Validaciones**: ningún mes faltante desde 2019, ningún archivo truncado y total nacional igual
   al anexo del DANE.
4. **Gold** ([sql/gold/](../sql/gold/), con DuckDB): variaciones (mensual, año corrido, anual),
   contribuciones con los ponderadores, rankings y brechas.
5. **Web** (`web/data/*.json`): lo que lee el tablero.

Si una validación falla, el comando se detiene y no escribe nada.

## ✅ Checkpoint
`uv run ipc agregar ...` termina con todas las validaciones en ✅ y `web/data/meta.json` muestra
el mes nuevo en `"ultimo"`.
